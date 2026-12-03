
import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { KeyRound } from 'lucide-react';

import { 
  Upload, 
  Video, 
  Users, 
  TrendingUp, 
  Settings,
  Trash2,
  Edit,
  Eye,
  Plus
} from 'lucide-react';
import { motion } from 'framer-motion';
import {
  calculateUnderstandingAnalytics,
  decodeAdvertisementDetails,
  encodeAdvertisementDetails,
  ADVERTISEMENT_REWARD_POINTS,
  type AdViewEvent,
} from '@/lib/understanding-metrics';

interface Question {
  id: string;
  question: string;
  options: string[];
  correctAnswer: number;
}

interface Ad {
  id: string;
  title: string;
  description: string;
  video_url: string;
  reward_points: number;
  questions?: Question[];
  key_message: string;
  created_at: string;
}

interface AdminStats {
  totalAds: number;
  totalUsers: number;
  totalViews: number;
  totalPointsDistributed: number;
  successfulVerifications: number;
  understandingRate: number;
}

interface ViewerRow {
  id: string;
  viewer_id: string;
  ad_title: string;
  key_message: string;
  understanding_score: 0 | 100;
  points_earned: number;
  last_watched: string;
}

const fetchAllAdViewEvents = async (): Promise<AdViewEvent[]> => {
  const pageSize = 1000;
  const events: AdViewEvent[] = [];

  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from('ad_views')
      .select('id, viewer_id, ad_id, points_earned, watched_at, earned')
      .order('watched_at', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (error) throw error;
    const page = (data || []) as AdViewEvent[];
    events.push(...page);
    if (page.length < pageSize) break;
  }

  return events;
};

const AdminDashboard: React.FC = () => {
  const navigate = useNavigate();
  const [ads, setAds] = useState<Ad[]>([]);
  const [completedViewers, setCompletedViewers] = useState<ViewerRow[]>([]);
  const [verifiedViewers, setVerifiedViewers] = useState<ViewerRow[]>([]);
  const [stats, setStats] = useState<AdminStats>({
    totalAds: 0,
    totalUsers: 0,
    totalViews: 0,
    totalPointsDistributed: 0,
    successfulVerifications: 0,
    understandingRate: 0,
  });
  const fetchViewersRequestId = useRef(0);
  const [showResetMetricsDialog, setShowResetMetricsDialog] = useState(false);
  const [resettingMetrics, setResettingMetrics] = useState(false);
  const [showUploadForm, setShowUploadForm] = useState(false);
  const [uploadData, setUploadData] = useState({
    title: '',
    description: '',
    keyMessage: '',
    videoUrl: '',
    rewardPoints: ADVERTISEMENT_REWARD_POINTS
  });
  const [questions, setQuestions] = useState<Question[]>([]);
  const [editQuestions, setEditQuestions] = useState<Question[]>([]);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [editVideoFile, setEditVideoFile] = useState<File | null>(null);
  const [editingAd, setEditingAd] = useState<Ad | null>(null);
  const [showPasswordDialog, setShowPasswordDialog] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const [editData, setEditData] = useState({
    title: '',
    description: '',
    keyMessage: '',
    videoUrl: '',
    rewardPoints: ADVERTISEMENT_REWARD_POINTS
  });
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const { toast } = useToast();

  useEffect(() => {
    // Server-side admin verification: redirect if not confirmed admin
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        navigate('/auth', { replace: true });
        return;
      }
      const { data: isAdmin, error } = await supabase.rpc('has_role', {
        _user_id: user.id,
        _role: 'admin',
      });
      if (error || !isAdmin) {
        navigate('/', { replace: true });
      }
    })();

    fetchAds().then(fetchViewers);

    const channel = supabase
      .channel('admin-dashboard-live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'ad_views' },
        () => {
          fetchViewers();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'advertisements' },
        () => {
          fetchAds().then(fetchViewers);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  const fetchViewers = async () => {
    const requestId = ++fetchViewersRequestId.current;
    try {
      const [all, { data: adData, error: adsError }] = await Promise.all([
        fetchAllAdViewEvents(),
        supabase.from('advertisements').select('*'),
      ]);

      if (adsError) throw adsError;
      if (requestId !== fetchViewersRequestId.current) return;

      const adsWithKeyMessages = (adData || []).map((ad) => {
        const adWithMessage = ad as typeof ad & { key_message?: string | null };
        return {
          id: ad.id,
          title: ad.title,
          key_message: adWithMessage.key_message || decodeAdvertisementDetails(ad.description).keyMessage,
          questions: Array.isArray(ad.questions) ? ad.questions : [],
        };
      });
      const analytics = calculateUnderstandingAnalytics(all, adsWithKeyMessages);
      const adById = new Map(adsWithKeyMessages.map((ad) => [ad.id, ad]));
      const toViewerRow = (view: (typeof analytics.completedViews)[number]): ViewerRow => ({
        id: view.id,
        viewer_id: view.viewer_id,
        ad_title: adById.get(view.ad_id)?.title || 'Advertisement',
        key_message: adById.get(view.ad_id)?.key_message || '—',
        understanding_score: view.understanding_score,
        points_earned: view.points_earned || 0,
        last_watched: view.verified_at || view.watched_at,
      });
      const earnedRows = all.filter((row) => row.earned);
      setCompletedViewers(analytics.completedViews.map(toViewerRow));
      setVerifiedViewers(analytics.verifiedViews.map(toViewerRow));

      const totalPoints = analytics.completedViews.reduce((sum, view) => sum + (view.points_earned || 0), 0);
      const uniqueViewers = new Set(analytics.completedViews.map((row) => row.viewer_id)).size;
      setStats(prev => ({
        ...prev,
        totalUsers: uniqueViewers,
        totalViews: analytics.completedViews.length,
        totalPointsDistributed: totalPoints,
        successfulVerifications: analytics.verifiedViews.length,
        understandingRate: analytics.understandingRate,
      }));
    } catch (error: any) {
      if (requestId === fetchViewersRequestId.current) {
        console.warn('Could not load viewers', error);
      }
    }
  };

  const handleResetMetrics = async () => {
    setResettingMetrics(true);
    try {
      const { data, error } = await supabase.functions.invoke('rewardad-metrics', {
        body: { action: 'reset_metrics' },
      });
      if (error) throw error;
      if (data?.success !== true) {
        throw new Error(data?.error || 'Analytics could not be reset.');
      }

      fetchViewersRequestId.current += 1;
      setCompletedViewers([]);
      setVerifiedViewers([]);
      setStats((current) => ({
        ...current,
        totalUsers: 0,
        totalViews: 0,
        totalPointsDistributed: 0,
        successfulVerifications: 0,
        understandingRate: 0,
      }));
      setShowResetMetricsDialog(false);
      toast({
        title: 'Metrics Reset',
        description: 'Viewer and verification history was cleared. Advertisements and questions remain intact.',
      });
      await fetchViewers();
    } catch (error: any) {
      toast({
        title: 'Reset failed',
        description: error?.message || 'Analytics could not be reset.',
        variant: 'destructive',
      });
    } finally {
      setResettingMetrics(false);
    }
  };

  const fetchAds = async () => {
    try {
      const { data, error } = await supabase
        .from('advertisements')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) throw error;

      // Transform data to match Ad interface
      const transformedAds = (data || []).map(ad => ({
        ...ad,
        reward_points: ADVERTISEMENT_REWARD_POINTS,
        description: decodeAdvertisementDetails(ad.description).description,
        key_message: (ad as typeof ad & { key_message?: string | null }).key_message || decodeAdvertisementDetails(ad.description).keyMessage,
        video_url: ad.video_url || '',
        questions: Array.isArray(ad.questions) 
          ? (ad.questions as any[]).map((q: any) => ({
              ...q,
              options: Array.isArray(q.options) ? q.options : []
            }))
          : []
      }));

      setAds(transformedAds);
      setStats(prev => ({ ...prev, totalAds: transformedAds.length }));
    } catch (error: any) {
      toast({
        title: "Error loading ads",
        description: error.message,
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const handleUploadAd = async (e: React.FormEvent) => {
    e.preventDefault();
    setUploading(true);

    try {
      let videoUrl = uploadData.videoUrl;

      // If a file is selected, upload it to Supabase storage
      if (videoFile) {
        const fileExt = videoFile.name.split('.').pop();
        const fileName = `${Date.now()}-${Math.random().toString(36).substring(7)}.${fileExt}`;
        const filePath = `ads/${fileName}`;

        const { error: uploadError } = await supabase.storage
          .from('videos')
          .upload(filePath, videoFile);

        if (uploadError) throw uploadError;

        // Get public URL
        const { data: { publicUrl } } = supabase.storage
          .from('videos')
          .getPublicUrl(filePath);

        videoUrl = publicUrl;
      }

      if (!videoUrl) {
        throw new Error('Please provide a video URL or upload a video file');
      }

      // Save to database
      const { data: newAd, error: insertError } = await supabase
        .from('advertisements')
        .insert({
          title: uploadData.title,
          description: encodeAdvertisementDetails(uploadData.description, uploadData.keyMessage),
          video_url: videoUrl,
          reward_points: ADVERTISEMENT_REWARD_POINTS,
          questions: questions.length > 0 ? (questions as any) : []
        })
        .select()
        .single();

      if (insertError) throw insertError;

      const transformedAd = {
        ...newAd,
        description: uploadData.description,
        key_message: uploadData.keyMessage,
        reward_points: ADVERTISEMENT_REWARD_POINTS,
        questions: (newAd.questions as any) || []
      };

      setAds(prev => [transformedAd, ...prev]);
      setStats(prev => ({ ...prev, totalAds: prev.totalAds + 1 }));

      toast({
        title: "Success!",
        description: "Advertisement uploaded successfully.",
      });

      setUploadData({
        title: '',
        description: '',
        keyMessage: '',
        videoUrl: '',
        rewardPoints: ADVERTISEMENT_REWARD_POINTS
      });
      setVideoFile(null);
      setQuestions([]);
      setShowUploadForm(false);
    } catch (error: any) {
      toast({
        title: "Upload failed",
        description: error.message || "Failed to upload advertisement.",
        variant: "destructive",
      });
    } finally {
      setUploading(false);
    }
  };

  const handleEditAd = (ad: Ad) => {
    setEditingAd(ad);
    setEditData({
      title: ad.title,
      description: ad.description,
      keyMessage: ad.key_message || '',
      videoUrl: ad.video_url,
      rewardPoints: ADVERTISEMENT_REWARD_POINTS
    });
    setEditQuestions(ad.questions || []);
  };

  const handleUpdateAd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAd) return;
    
    setUploading(true);

    try {
      let videoUrl = editData.videoUrl;

      // If a new file is selected, upload it
      if (editVideoFile) {
        const fileExt = editVideoFile.name.split('.').pop();
        const fileName = `${Date.now()}-${Math.random().toString(36).substring(7)}.${fileExt}`;
        const filePath = `ads/${fileName}`;

        const { error: uploadError } = await supabase.storage
          .from('videos')
          .upload(filePath, editVideoFile);

        if (uploadError) throw uploadError;

        // Get public URL
        const { data: { publicUrl } } = supabase.storage
          .from('videos')
          .getPublicUrl(filePath);

        videoUrl = publicUrl;
      }

      // Update in database
      const { error: updateError } = await supabase
        .from('advertisements')
        .update({
          title: editData.title,
          description: encodeAdvertisementDetails(editData.description, editData.keyMessage),
          video_url: videoUrl,
          reward_points: ADVERTISEMENT_REWARD_POINTS,
          questions: editQuestions.length > 0 ? (editQuestions as any) : []
        })
        .eq('id', editingAd.id);

      if (updateError) throw updateError;

      setAds(prev => prev.map(ad => 
        ad.id === editingAd.id 
          ? {
              ...ad,
              title: editData.title,
              description: editData.description,
              key_message: editData.keyMessage,
              video_url: videoUrl,
              reward_points: ADVERTISEMENT_REWARD_POINTS,
              questions: editQuestions
            }
          : ad
      ));

      toast({
        title: "Success!",
        description: "Advertisement updated successfully.",
      });

      setEditingAd(null);
      setEditVideoFile(null);
      setEditQuestions([]);
    } catch (error: any) {
      toast({
        title: "Update failed",
        description: error.message || "Failed to update advertisement.",
        variant: "destructive",
      });
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteAd = async (adId: string) => {
    if (!confirm('Are you sure you want to delete this advertisement?')) return;

    try {
      const { error } = await supabase
        .from('advertisements')
        .delete()
        .eq('id', adId);

      if (error) throw error;

      setAds(prev => prev.filter(ad => ad.id !== adId));
      setStats(prev => ({ ...prev, totalAds: Math.max(0, prev.totalAds - 1) }));

      toast({
        title: "Deleted",
        description: "Advertisement deleted successfully.",
      });
    } catch (error: any) {
      toast({
        title: "Delete failed",
        description: error.message,
        variant: "destructive",
      });
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto mb-4"></div>
          <p className="text-muted-foreground">Loading admin dashboard...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-gray-100">
      {/* Header */}
      <header className="bg-white shadow-sm border-b">
        <div className="max-w-7xl mx-auto px-4 py-4 flex justify-between items-center">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Admin Dashboard</h1>
            <p className="text-sm text-muted-foreground">Manage advertisements and monitor performance</p>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="destructive"
              onClick={() => setShowResetMetricsDialog(true)}
              disabled={resettingMetrics}
            >
              <Trash2 className="mr-1 h-4 w-4" />
              Reset Metrics
            </Button>
            <Button
              variant="outline"
              onClick={() => setShowPasswordDialog(true)}
            >
              <KeyRound className="h-4 w-4 mr-1" />
              Change Password
            </Button>
            <Button
              variant="outline"
              onClick={() => navigate('/')}
            >
              ← Back to User Dashboard
            </Button>
          </div>
        </div>
      </header>

      <AlertDialog
        open={showResetMetricsDialog}
        onOpenChange={(open) => {
          if (!resettingMetrics) setShowResetMetricsDialog(open);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset Metrics?</AlertDialogTitle>
            <AlertDialogDescription>
              Reset all analytics metrics? Advertisements and verification questions will remain intact.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={resettingMetrics}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              asChild
              onClick={(event) => {
                event.preventDefault();
                void handleResetMetrics();
              }}
            >
              <Button variant="destructive" type="button" disabled={resettingMetrics}>
                {resettingMetrics ? 'Resetting...' : 'Reset Metrics'}
              </Button>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={showPasswordDialog} onOpenChange={(open) => {
        setShowPasswordDialog(open);
        if (!open) { setNewPassword(''); setConfirmPassword(''); }
      }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Change Admin Password</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="new-password">New Password</Label>
              <Input
                id="new-password"
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="At least 6 characters"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="confirm-password">Confirm Password</Label>
              <Input
                id="confirm-password"
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter new password"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowPasswordDialog(false)} disabled={changingPassword}>
              Cancel
            </Button>
            <Button
              disabled={changingPassword}
              onClick={async () => {
                if (newPassword.length < 6) {
                  toast({ title: 'Password too short', description: 'Use at least 6 characters.', variant: 'destructive' });
                  return;
                }
                if (newPassword !== confirmPassword) {
                  toast({ title: 'Passwords do not match', variant: 'destructive' });
                  return;
                }
                setChangingPassword(true);
                const { error } = await supabase.auth.updateUser({ password: newPassword });
                setChangingPassword(false);
                if (error) {
                  toast({ title: 'Failed to update password', description: error.message, variant: 'destructive' });
                } else {
                  toast({ title: 'Password updated', description: 'Your password has been changed.' });
                  setShowPasswordDialog(false);
                  setNewPassword('');
                  setConfirmPassword('');
                }
              }}
            >
              {changingPassword ? 'Updating...' : 'Update Password'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <div className="max-w-7xl mx-auto p-6">
        {/* Stats Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6 gap-6 mb-8">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
          >
            <Card className="bg-gradient-to-r from-blue-500 to-blue-600 text-white">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Total Ads</CardTitle>
                <Video className="h-4 w-4" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{stats.totalAds}</div>
                <p className="text-xs text-blue-100">Active advertisements</p>
              </CardContent>
            </Card>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2 }}
          >
            <Card className="bg-gradient-to-r from-green-500 to-green-600 text-white">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Total Viewers</CardTitle>
                <Users className="h-4 w-4" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{stats.totalUsers}</div>
                <p className="text-xs text-green-100">Unique ad watchers</p>
              </CardContent>
            </Card>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.3 }}
          >
            <Card className="bg-gradient-to-r from-purple-500 to-purple-600 text-white">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Total Views</CardTitle>
                <Eye className="h-4 w-4" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{stats.totalViews}</div>
                <p className="text-xs text-purple-100">Ad completions</p>
              </CardContent>
            </Card>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.4 }}
          >
            <Card className="bg-gradient-to-r from-orange-500 to-orange-600 text-white">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Points Distributed</CardTitle>
                <TrendingUp className="h-4 w-4" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{stats.totalPointsDistributed.toLocaleString()}</div>
                <p className="text-xs text-orange-100">Total rewards given</p>
              </CardContent>
            </Card>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.45 }}
          >
            <Card className="border-l-4 border-primary">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Successful Verifications</CardTitle>
                <TrendingUp className="h-4 w-4 text-primary" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{stats.successfulVerifications}</div>
                <p className="text-xs text-muted-foreground">Passed checks with rewards recorded</p>
              </CardContent>
            </Card>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.5 }}
          >
            <Card className="bg-gradient-to-r from-teal-600 to-cyan-600 text-white">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Understanding Rate</CardTitle>
                <TrendingUp className="h-4 w-4" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{stats.understandingRate.toFixed(1)}%</div>
                <p className="text-xs text-teal-50">Percentage of viewers who successfully completed the Understanding Check.</p>
                <p className="text-xs text-teal-50">Successful Verifications ÷ Completed Views × 100</p>
              </CardContent>
            </Card>
          </motion.div>
        </div>

        {/* Upload Section */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.5 }}
          className="mb-8"
        >
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Upload className="h-5 w-5" />
                    Upload New Advertisement
                  </CardTitle>
                  <p className="text-sm text-muted-foreground mt-1">
                    Add video advertisements and define the key message to verify
                  </p>
                </div>
                <Button 
                  onClick={() => setShowUploadForm(!showUploadForm)}
                  className="bg-gradient-to-r from-blue-500 to-purple-600 hover:from-blue-600 hover:to-purple-700"
                >
                  <Plus className="h-4 w-4 mr-2" />
                  Add New Ad
                </Button>
              </div>
            </CardHeader>
            
            {showUploadForm && (
              <CardContent>
                <form onSubmit={handleUploadAd} className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="title">Advertisement Title</Label>
                      <Input
                        id="title"
                        value={uploadData.title}
                        onChange={(e) => setUploadData(prev => ({ ...prev, title: e.target.value }))}
                        placeholder="Enter ad title"
                        required
                      />
                    </div>
                    
                    <div className="space-y-2">
                      <Label htmlFor="points">Reward Points</Label>
                      <Input
                        id="points"
                        type="number"
                        min="2"
                        max="2"
                        value={uploadData.rewardPoints}
                        onChange={(e) => setUploadData(prev => ({ ...prev, rewardPoints: parseInt(e.target.value) }))}
                        placeholder="2 points per advertisement"
                        readOnly
                        required
                      />
                    </div>
                  </div>
                  
                  <div className="space-y-2">
                    <Label htmlFor="videoUrl">Video URL</Label>
                    <Input
                      id="videoUrl"
                      type="url"
                      value={uploadData.videoUrl}
                      onChange={(e) => setUploadData(prev => ({ ...prev, videoUrl: e.target.value }))}
                      placeholder="Enter video URL (MP4, WebM, MOV supported)"
                      disabled={!!videoFile}
                    />
                  </div>

                  <div className="flex items-center gap-4">
                    <div className="flex-1 h-px bg-border" />
                    <span className="text-xs text-muted-foreground">OR</span>
                    <div className="flex-1 h-px bg-border" />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="videoFile">Upload Video File</Label>
                    <Input
                      id="videoFile"
                      type="file"
                      accept="video/*"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          setVideoFile(file);
                          setUploadData(prev => ({ ...prev, videoUrl: '' }));
                        }
                      }}
                      disabled={!!uploadData.videoUrl}
                    />
                    {videoFile && (
                      <p className="text-xs text-muted-foreground">
                        Selected: {videoFile.name} ({(videoFile.size / 1024 / 1024).toFixed(2)} MB)
                      </p>
                    )}
                    <p className="text-xs text-muted-foreground">
                      Supported formats: MP4, WebM, MOV, AVI. Max size: 100MB
                    </p>
                  </div>
                  
                  <div className="space-y-2">
                    <Label htmlFor="description">Description</Label>
                    <Textarea
                      id="description"
                      value={uploadData.description}
                      onChange={(e) => setUploadData(prev => ({ ...prev, description: e.target.value }))}
                      placeholder="Enter ad description (optional)"
                      rows={3}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="keyMessage">Key Message</Label>
                    <Textarea
                      id="keyMessage"
                      value={uploadData.keyMessage}
                      onChange={(e) => setUploadData(prev => ({ ...prev, keyMessage: e.target.value }))}
                      placeholder="What is the one thing viewers should understand from this advertisement?"
                      rows={2}
                      required
                    />
                  </div>

                  {/* Understanding check questions */}
                  <div className="space-y-4 border-t pt-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <Label className="text-base">Understanding Check Questions (Optional)</Label>
                        <p className="text-xs text-muted-foreground mt-1">
                          Add questions to verify the key message after viewers watch the ad
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          console.log('Add Question clicked - Upload form', questions.length);
                          const newQuestion: Question = {
                            id: Date.now().toString(),
                            question: '',
                            options: ['', '', '', ''],
                            correctAnswer: 0
                          };
                          setQuestions([...questions, newQuestion]);
                          console.log('Question added, new length:', questions.length + 1);
                        }}
                      >
                        <Plus className="h-4 w-4 mr-2" />
                        Add Verification Question
                      </Button>
                    </div>

                    {questions.map((q, qIndex) => (
                      <Card key={q.id} className="p-4 bg-muted/30">
                        <div className="space-y-3">
                          <div className="flex items-center justify-between">
                            <Label className="text-sm font-medium">Verification Question {qIndex + 1}</Label>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => setQuestions(questions.filter((_, i) => i !== qIndex))}
                            >
                              <Trash2 className="h-4 w-4 text-red-500" />
                            </Button>
                          </div>
                          
                          <Input
                            value={q.question}
                            onChange={(e) => {
                              const updated = [...questions];
                              updated[qIndex].question = e.target.value;
                              setQuestions(updated);
                            }}
                            placeholder="Enter the verification question"
                            required={questions.length > 0}
                          />

                          <div className="space-y-2">
                            <Label className="text-xs text-muted-foreground">Answer Options</Label>
                            {(q.options || []).map((option, optIndex) => (
                              <div key={optIndex} className="flex gap-2 items-center">
                                <Input
                                  value={option}
                                  onChange={(e) => {
                                    const updated = [...questions];
                                    updated[qIndex].options[optIndex] = e.target.value;
                                    setQuestions(updated);
                                  }}
                                  placeholder={`Option ${optIndex + 1}`}
                                  required={questions.length > 0}
                                />
                                <input
                                  type="radio"
                                  name={`correct-${qIndex}`}
                                  checked={q.correctAnswer === optIndex}
                                  onChange={() => {
                                    const updated = [...questions];
                                    updated[qIndex].correctAnswer = optIndex;
                                    setQuestions(updated);
                                  }}
                                  className="h-4 w-4"
                                />
                                <Label className="text-xs whitespace-nowrap">
                                  Correct
                                </Label>
                              </div>
                            ))}
                          </div>
                        </div>
                      </Card>
                    ))}

                    {questions.length > 0 && (
                      <p className="text-xs text-muted-foreground">
                        ✓ {questions.length} question{questions.length !== 1 ? 's' : ''} added
                      </p>
                    )}
                  </div>
                  
                  <div className="flex gap-2">
                    <Button type="submit" disabled={uploading}>
                      {uploading ? "Uploading..." : "Upload Advertisement"}
                    </Button>
                    <Button 
                      type="button" 
                      variant="outline" 
                      onClick={() => setShowUploadForm(false)}
                    >
                      Cancel
                    </Button>
                  </div>
                </form>
              </CardContent>
            )}
          </Card>
        </motion.div>

        {/* Viewers (people who watched ads) */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.55 }}
          className="mb-8"
        >
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Users className="h-5 w-5" />
                Ad Viewers
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                        Track who completed videos and verified understanding of key messages
              </p>
            </CardHeader>
            <CardContent>
              <Tabs defaultValue="completed" className="w-full">
                <TabsList className="grid w-full grid-cols-2 max-w-md">
                  <TabsTrigger value="completed">
                    Completed Views ({completedViewers.length})
                  </TabsTrigger>
                  <TabsTrigger value="verified">
                    Understanding Verified ({verifiedViewers.length})
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="completed" className="mt-4">
                  {completedViewers.length === 0 ? (
                    <div className="text-center py-8 text-sm text-muted-foreground">
                      No completed views yet. Once someone finishes watching an ad they'll appear here.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b text-left text-muted-foreground">
                            <th className="py-2 pr-4">Viewer</th>
                            <th className="py-2 pr-4">Advertisement</th>
                            <th className="py-2 pr-4">Key Message</th>
                            <th className="py-2 pr-4">Understanding Score</th>
                            <th className="py-2 pr-4">Last Watched</th>
                          </tr>
                        </thead>
                        <tbody>
                          {completedViewers.map((v) => (
                            <tr key={v.id} className="border-b last:border-0">
                              <td className="py-2 pr-4 font-mono text-xs">{v.viewer_id}</td>
                              <td className="py-2 pr-4">{v.ad_title}</td>
                              <td className="py-2 pr-4">{v.key_message}</td>
                              <td className="py-2 pr-4">{v.understanding_score}%</td>
                              <td className="py-2 pr-4">
                                {new Date(v.last_watched).toLocaleString()}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </TabsContent>

                <TabsContent value="verified" className="mt-4">
                  {verifiedViewers.length === 0 ? (
                    <div className="text-center py-8 text-sm text-muted-foreground">
                      No understanding verifications yet. Successful key-message checks will appear here.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b text-left text-muted-foreground">
                            <th className="py-2 pr-4">Viewer</th>
                            <th className="py-2 pr-4">Advertisement</th>
                            <th className="py-2 pr-4">Key Message</th>
                            <th className="py-2 pr-4">Understanding Score</th>
                            <th className="py-2 pr-4">Reward Earned</th>
                            <th className="py-2 pr-4">Verified At</th>
                          </tr>
                        </thead>
                        <tbody>
                          {verifiedViewers.map((v) => (
                            <tr key={v.id} className="border-b last:border-0">
                              <td className="py-2 pr-4 font-mono text-xs">{v.viewer_id}</td>
                              <td className="py-2 pr-4">{v.ad_title}</td>
                              <td className="py-2 pr-4">{v.key_message}</td>
                              <td className="py-2 pr-4">{v.understanding_score}%</td>
                              <td className="py-2 pr-4">{v.points_earned}</td>
                              <td className="py-2 pr-4">
                                {new Date(v.last_watched).toLocaleString()}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </TabsContent>
              </Tabs>
            </CardContent>
          </Card>
        </motion.div>

        {/* Ads Management */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.6 }}
        >
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Settings className="h-5 w-5" />
                Manage Advertisements
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                View, edit, and delete existing advertisements
              </p>
            </CardHeader>
            <CardContent>
              {ads.length === 0 ? (
                <div className="text-center py-12">
                  <Video className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
                  <h3 className="text-lg font-medium text-muted-foreground mb-2">
                    No advertisements yet
                  </h3>
                  <p className="text-sm text-muted-foreground">
                    Upload your first advertisement to get started!
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {ads.map((ad, index) => (
                    <motion.div
                      key={ad.id}
                      initial={{ opacity: 0, x: -20 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ delay: 0.1 * index }}
                    >
                      <Card className="border-l-4 border-l-blue-500">
                        <CardContent className="p-4">
                          <div className="flex items-start justify-between">
                            <div className="flex-1">
                              <h3 className="font-semibold text-lg mb-2">{ad.title}</h3>
                              {ad.key_message && (
                                <p className="text-sm mb-2">
                                  <span className="font-medium">Key Message:</span> {ad.key_message}
                                </p>
                              )}
                              {ad.description && (
                                <p className="text-sm text-muted-foreground mb-2">
                                  {ad.description}
                                </p>
                              )}
                              <div className="flex items-center gap-4 text-sm text-muted-foreground">
                                <span>Reward: {ADVERTISEMENT_REWARD_POINTS} points</span>
                                <span>•</span>
                                <span>Created: {new Date(ad.created_at).toLocaleDateString()}</span>
                                {ad.questions && ad.questions.length > 0 && (
                                  <>
                                    <span>•</span>
                                    <span className="text-blue-600">
                                      📝 {ad.questions.length} Verification Question{ad.questions.length !== 1 ? 's' : ''}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>
                            
                            <div className="flex items-center gap-2">
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => window.open(ad.video_url, '_blank')}
                              >
                                <Eye className="h-4 w-4 mr-1" />
                                View
                              </Button>
                              <Button
                                variant="default"
                                size="sm"
                                onClick={() => handleEditAd(ad)}
                                className="bg-blue-600 hover:bg-blue-700"
                              >
                                <Edit className="h-4 w-4 mr-1" />
                                Edit & Questions
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => handleDeleteAd(ad.id)}
                                className="text-red-600 hover:text-red-700"
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    </motion.div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </motion.div>
      </div>

      {/* Edit Dialog */}
      <Dialog open={!!editingAd} onOpenChange={(open) => {
        if (!open) {
          setEditingAd(null);
          setEditQuestions([]);
          setEditVideoFile(null);
        }
      }}>
        <DialogContent className="flex max-h-[90dvh] w-[calc(100vw-1rem)] max-w-2xl flex-col overflow-hidden p-6">
          <DialogHeader>
            <DialogTitle>Edit Advertisement</DialogTitle>
          </DialogHeader>
          {editingAd && (
            <form onSubmit={handleUpdateAd} className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <div
                className="flex-1 min-h-0 overflow-y-auto overscroll-contain pr-2"
                style={{ WebkitOverflowScrolling: 'touch' }}
              >
                <div className="space-y-4 pb-4">
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="edit-title">Advertisement Title</Label>
                      <Input
                        id="edit-title"
                        value={editData.title}
                        onChange={(e) => setEditData(prev => ({ ...prev, title: e.target.value }))}
                        placeholder="Enter ad title"
                        required
                      />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="edit-points">Reward Points</Label>
                      <Input id="edit-points" value="2 points" readOnly />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="edit-description">Description</Label>
                    <Textarea
                      id="edit-description"
                      value={editData.description}
                      onChange={(e) => setEditData(prev => ({ ...prev, description: e.target.value }))}
                      placeholder="Enter ad description (optional)"
                      rows={2}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="edit-keyMessage">Key Message</Label>
                    <Textarea
                      id="edit-keyMessage"
                      value={editData.keyMessage}
                      onChange={(e) => setEditData(prev => ({ ...prev, keyMessage: e.target.value }))}
                      placeholder="What is the one thing viewers should understand from this advertisement?"
                      rows={2}
                      required
                    />
                  </div>

                  <div className="space-y-4 rounded-lg border-2 border-primary/30 bg-primary/5 p-4">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <Label className="flex items-center gap-2 text-lg font-semibold">
                          📝 Understanding Check Questions
                        </Label>
                        <p className="mt-1 text-sm text-muted-foreground">
                          {editQuestions.length > 0
                            ? `${editQuestions.length} question${editQuestions.length !== 1 ? 's' : ''} - Click fields below to edit`
                            : 'Add questions to verify the key message after viewers watch the ad'}
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="default"
                        size="sm"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          const newQuestion: Question = {
                            id: Date.now().toString(),
                            question: '',
                            options: ['', '', '', ''],
                            correctAnswer: 0
                          };
                          setEditQuestions([...editQuestions, newQuestion]);
                        }}
                      >
                        <Plus className="mr-2 h-4 w-4" />
                        Add Verification Question
                      </Button>
                    </div>

                    {editQuestions.map((q, qIndex) => (
                      <Card key={q.id} className="border-2 bg-background p-4">
                        <div className="space-y-3">
                          <div className="flex items-center justify-between gap-3">
                            <Label className="text-base font-semibold">Verification Question {qIndex + 1}</Label>
                            <Button
                              type="button"
                              variant="destructive"
                              size="sm"
                              onClick={() => setEditQuestions(editQuestions.filter((_, i) => i !== qIndex))}
                            >
                              <Trash2 className="mr-1 h-4 w-4" />
                              Remove
                            </Button>
                          </div>

                          <Input
                            value={q.question}
                            onChange={(e) => {
                              const updated = [...editQuestions];
                              updated[qIndex].question = e.target.value;
                              setEditQuestions(updated);
                            }}
                            placeholder="Enter the verification question"
                            required={editQuestions.length > 0}
                          />

                          <div className="space-y-2">
                            <Label className="text-xs text-muted-foreground">Answer Options</Label>
                            {(q.options || []).map((option, optIndex) => (
                              <div key={optIndex} className="flex items-center gap-2">
                                <Input
                                  value={option}
                                  onChange={(e) => {
                                    const updated = [...editQuestions];
                                    updated[qIndex].options[optIndex] = e.target.value;
                                    setEditQuestions(updated);
                                  }}
                                  placeholder={`Option ${optIndex + 1}`}
                                  required={editQuestions.length > 0}
                                />
                                <input
                                  type="radio"
                                  name={`edit-correct-${qIndex}`}
                                  checked={q.correctAnswer === optIndex}
                                  onChange={() => {
                                    const updated = [...editQuestions];
                                    updated[qIndex].correctAnswer = optIndex;
                                    setEditQuestions(updated);
                                  }}
                                  className="h-4 w-4"
                                />
                                <Label className="whitespace-nowrap text-xs">
                                  Correct
                                </Label>
                              </div>
                            ))}
                          </div>
                        </div>
                      </Card>
                    ))}

                    {editQuestions.length === 0 && (
                      <div className="py-8 text-center text-muted-foreground">
                        <p className="text-sm font-medium">No verification questions added yet</p>
                        <p className="mt-1 text-xs">Add a verification question to measure understanding</p>
                      </div>
                    )}
                  </div>

                  <div className="space-y-4 rounded-lg bg-muted/30 p-4">
                    <h3 className="text-sm font-semibold text-muted-foreground">Video Settings (Optional)</h3>
                    <div className="space-y-2">
                      <Label htmlFor="edit-videoUrl">Video URL</Label>
                      <Input
                        id="edit-videoUrl"
                        type="url"
                        value={editData.videoUrl}
                        onChange={(e) => setEditData(prev => ({ ...prev, videoUrl: e.target.value }))}
                        placeholder="Enter video URL"
                        disabled={!!editVideoFile}
                      />
                    </div>

                    <div className="flex items-center gap-4">
                      <div className="h-px flex-1 bg-border" />
                      <span className="text-xs text-muted-foreground">OR</span>
                      <div className="h-px flex-1 bg-border" />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="edit-videoFile">Upload New Video File</Label>
                      <Input
                        id="edit-videoFile"
                        type="file"
                        accept="video/*"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) {
                            setEditVideoFile(file);
                          }
                        }}
                        disabled={!!editData.videoUrl && !editVideoFile}
                      />
                      {editVideoFile && (
                        <p className="text-xs text-muted-foreground">
                          Selected: {editVideoFile.name} ({(editVideoFile.size / 1024 / 1024).toFixed(2)} MB)
                        </p>
                      )}
                      <p className="text-xs text-muted-foreground">
                        Leave empty to keep current video. Max size: 100MB
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-4 flex shrink-0 justify-end gap-2 border-t pt-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setEditingAd(null)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={uploading}>
                  {uploading ? "Updating..." : "Update Advertisement"}
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default AdminDashboard;
